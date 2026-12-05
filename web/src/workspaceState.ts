// What the workspace panes share: open tabs, the selection, the focused item and pane modes.
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Subject } from './actions';
import type { OpenModel } from './core';
import { DEFAULT_LAYOUT, type LayoutOptions } from './layout';
import type { Command, Metamodel, Outcome } from './model';
import { createStore, type Store } from './store';

export interface WorkspaceState {
  /** Open views and saved matrices (`matrix-…`), in tab order. */
  tabs: string[];
  /** The relationships of a selected matrix cell when it has several: the inspector lists them. */
  group: string[] | null;
  active: string | null;
  /** Selected diagram objects and connections in the active view. */
  selection: string[];
  /** The concept, view or folder the inspector shows and the tree highlights. */
  subject: Subject | null;
  /** Expanded tree folders. */
  expanded: ReadonlySet<string>;
  sidebarMode: SidebarMode;
  /** Views shown light with exact colours in dark theme. */
  paper: ReadonlySet<string>;
  /** Ask the tree to scroll to this item (`seq` repeats a request). */
  treeReveal: { id: string; seq: number } | null;
  /** Ask the canvas to bring these objects into view. */
  canvasReveal: { ids: string[]; seq: number } | null;
  /** An inline rename in progress: of a diagram object on the canvas, an item in the tree or a
   *  matrix in the sidebar's list. */
  renaming: Renaming | null;
  /** The view being laid out (`layout.ts`), while ELK runs. */
  layingOut: string | null;
  /** The layout options, remembered per model (`layout.ts`). */
  layout: LayoutOptions;
}

/** What the sidebar lists: the Views folder, the model tree, or the saved matrices. */
export type SidebarMode = 'views' | 'model' | 'matrices';

export interface Renaming {
  id: string;
  where: 'canvas' | 'tree' | 'matrices';
  /** A new element named right after it was created: typing the name of an existing element
   *  of its type offers to use that one instead, with this command in place of the creation. */
  fresh?: { useExisting(concept: string): Command };
  /** Named right after it was created (an element, note or group): Esc keeps what was typed. */
  created?: boolean;
}

export interface Workspace {
  model: OpenModel;
  mm: Metamodel;
  store: Store<WorkspaceState>;
  /** Runs a command and applies its outcome; null (and a toast) when it is refused. */
  run(command: Command): Outcome | null;
  /** Undoes the last command and applies its outcome. */
  undo(): void;
  toast(message: string): void;
}

export function createWorkspaceStore(): Store<WorkspaceState> {
  return createStore<WorkspaceState>({
    tabs: [],
    group: null,
    active: null,
    selection: [],
    subject: null,
    expanded: new Set(),
    sidebarMode: 'views',
    paper: new Set(),
    treeReveal: null,
    canvasReveal: null,
    renaming: null,
    layingOut: null,
    layout: DEFAULT_LAYOUT,
  });
}

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const w = useContext(WorkspaceContext);
  if (!w) throw new Error('outside a workspace');
  return w;
}

/** Re-renders when the model changes (a command, undo or redo); returns its revision. */
export function useModelRev(model: OpenModel): number {
  return useSyncExternalStore(model.subscribe, model.rev);
}
