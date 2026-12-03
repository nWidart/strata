// What the workspace panes share: open tabs, the selection, the focused item and pane modes.
import { createContext, useContext } from 'react';
import type { Subject } from './actions';
import type { OpenModel } from './core';
import type { Metamodel } from './model';
import { createStore, type Store } from './store';

export interface WorkspaceState {
  /** Open views, in tab order. */
  tabs: string[];
  active: string | null;
  /** Selected diagram objects and connections in the active view. */
  selection: string[];
  /** The concept, view or folder the inspector shows and the tree highlights. */
  subject: Subject | null;
  /** Expanded tree folders. */
  expanded: ReadonlySet<string>;
  sidebarMode: 'views' | 'model';
  /** Views shown light with exact colours in dark theme. */
  paper: ReadonlySet<string>;
  /** Ask the tree to scroll to this item (`seq` repeats a request). */
  treeReveal: { id: string; seq: number } | null;
  /** Ask the canvas to bring these objects into view. */
  canvasReveal: { ids: string[]; seq: number } | null;
}

export interface Workspace {
  model: OpenModel;
  mm: Metamodel;
  store: Store<WorkspaceState>;
}

export function createWorkspaceStore(): Store<WorkspaceState> {
  return createStore<WorkspaceState>({
    tabs: [],
    active: null,
    selection: [],
    subject: null,
    expanded: new Set(),
    sidebarMode: 'views',
    paper: new Set(),
    treeReveal: null,
    canvasReveal: null,
  });
}

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const w = useContext(WorkspaceContext);
  if (!w) throw new Error('outside a workspace');
  return w;
}
