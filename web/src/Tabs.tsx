// One tab per open view or relationship matrix. Middle-click or × closes; ⌃Tab cycles; right-click for more.
import { Tabs as BaseTabs } from '@base-ui/react/tabs';
import { useEffect, useRef } from 'react';
import { CloseIcon, DiagramIcon, GridIcon, PaperIcon } from './icons';
import { matrixName, type MatrixEntry } from './matrix';
import { useStore } from './store';
import { useWorkspace } from './workspaceState';

export function Tabs({ matrices, onActivate, onClose, onMenu }: {
  /** The model's saved matrices, by tab id. */
  matrices: ReadonlyMap<string, MatrixEntry>;
  onActivate(id: string): void;
  onClose(id: string): void;
  onMenu(id: string, x: number, y: number): void;
}) {
  const { model, store } = useWorkspace();
  const tabs = useStore(store, (s) => s.tabs);
  const active = useStore(store, (s) => s.active);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active]);
  if (!tabs.length) return null;
  return (
    // The tabs have no panels: the canvas below shows whichever view is active.
    <BaseTabs.Root className="tabs-root" value={active} onValueChange={onActivate}>
      <BaseTabs.List className="tabs" aria-label="Open views" ref={strip}>
        {tabs.map((id) => {
          const v = model.view(id);
          const matrix = matrices.get(id)?.matrix;
          const name = matrix ? matrixName(matrix) : v?.name || 'Unnamed view';
          return (
            <BaseTabs.Tab
              key={id}
              value={id}
              // A div, since the tab holds its close button.
              nativeButton={false}
              render={<div />}
              className={`tab${id === active ? ' active' : ''}`}
              data-tip={name}
              data-view={id}
              onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(id); } }}
              onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
              onContextMenu={(e) => { e.preventDefault(); onMenu(id, e.clientX, e.clientY); }}
            >
              <span className="tab-icon">{matrix ? <GridIcon /> : v?.kind === 'archimate' ? <DiagramIcon /> : <PaperIcon />}</span>
              <span className="tab-name">{name}</span>
              <button className="tab-close" aria-label={`Close ${name}`} data-tip="Close (middle-click)" onClick={(e) => { e.stopPropagation(); onClose(id); }}>
                <CloseIcon size={12} />
              </button>
            </BaseTabs.Tab>
          );
        })}
      </BaseTabs.List>
    </BaseTabs.Root>
  );
}
