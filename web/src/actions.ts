// The app's action registry (umlaut's pattern). The command palette lists these, the global
// keyboard shortcuts dispatch to them and the right-click menus are built from them, so a label
// or shortcut is written once. To add a feature: add its actions to ACTIONS (and the commands
// they need to AppCommands, implemented in Workspace.tsx or App.tsx), then put their ids in
// MENUS where they belong.
import type { ReactNode } from 'react';
import type { MenuItem } from './ContextMenu';
import type { Alignment, ElementTypeName, HistoryState, ItemKind, Metamodel, ProfileData, Snapshot, ViewData, ViewNode } from './model';
import { isMatrixTab } from './matrix';
import { inModel, type Pack, type PackKind } from './packs';
import type { Theme, ThemeSetting } from './theme';
import { allowsElement } from './viewpoints';
import type { SidebarMode } from './workspaceState';

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Whether keys typed at `t` go into a text field. */
export const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');

/** What the app can do. Actions call these; they never reach into components. */
export interface AppCommands {
  openFile(): void;
  openSample(): void;
  /** Opens New model: Blank or a starter, made in the folder the library shows. */
  newModel(): void;
  closeModel(): void;
  openPalette(): void;
  openGoTo(): void;
  /** Opens Find and replace, on the open view when there is one, else on the model. */
  openFind(): void;
  showNotationSheet(): void;
  /** The keyboard shortcuts panel (⌘/), listing what this registry binds. */
  openShortcuts(): void;
  openAbout(): void;
  setTheme(s: ThemeSetting): void;
  // Panes
  toggleSidebar(): void;
  toggleInspector(): void;
  toggleProblems(): void;
  /** Shows or hides (or, with `open`, shows or hides as asked) the specializations manager,
   *  beside the problems (non-modal). */
  toggleSpecializations(open?: boolean): void;
  /** Opens the import of specializations from a bundled pack or a model file. */
  importSpecializations(): void;
  setSidebarMode(mode: SidebarMode): void;
  // Views and tabs
  openView(id: string): void;
  closeTab(id: string): void;
  closeOtherTabs(id: string): void;
  cycleTab(by: 1 | -1): void;
  togglePaper(): void;
  // Canvas
  fit(): void;
  zoomTo(zoom: number): void;
  zoomBy(dir: 1 | -1): void;
  selectAll(): void;
  clearSelection(): void;
  // Items
  revealInView(conceptId: string, viewId?: string): void;
  revealInTree(id: string): void;
  viewsShowing(conceptId: string): { id: string; name: string }[];
  copy(text: string, what: string): void;
  // Editing
  undo(): void;
  redo(): void;
  save(): void;
  saveAs(): void;
  /** Opens the Export dialog. */
  openExport(): void;
  /** Repeats the last export with its settings, on the active view; opens Export the first time. */
  exportAgain(): void;
  /** Puts the selection (or else the active view) on the clipboard as a PNG, with the PNG
   *  export's settings. */
  copyImage(): void;
  /** Starts an inline rename: of the one selected object on the canvas, else of the subject in
   *  the tree; a connection's name is edited in the inspector. */
  rename(c: ActionContext): void;
  /** Moves the selected objects by (dx, dy) px: one undo entry for a run of quick nudges. */
  nudge(dx: number, dy: number): void;
  removeFromView(ids: string[]): void;
  /** Archi's Copy (or Cut: copy, then remove from the view) of the selected objects, with the
   *  connections between them. Returns what was copied. */
  copyObjects(cut: boolean): Snapshot | null;
  /** Archi's Paste into the active view. */
  paste(): void;
  /** Creates an ArchiMate view in `folder` (when it is the Views folder or one in it, else in
   *  the Views folder), opens it and names it in the tree. */
  newView(folder?: string): void;
  /** Saves a new relationship matrix in the model, opens it and names it in the sidebar. */
  newMatrix(): void;
  /** Starts naming the saved matrix of tab `tab` in the sidebar's list. */
  renameMatrix(tab: string): void;
  /** Saves a copy of a matrix, opens it and names it. */
  duplicateMatrix(tab: string): void;
  /** Deletes a saved matrix from the model (undoable); its tab closes. */
  deleteMatrix(tab: string): void;
  /** The tree's Duplicate of elements and views. */
  duplicate(ids: string[]): void;
  /** Removes every bendpoint of the connections, so they run straight. */
  deleteBendpoints(ids: string[]): void;
  /** Asks (listing what else goes and where), then deletes from the model. */
  deleteFromModel(ids: string[]): void;
  /** Runs an alignment tool on the objects `ids`, the last being the primary selection. */
  align(ids: string[], alignment: Alignment): void;
  /** Lays out the active view, or only the objects `scope` (of one container), with ELK off the
   *  main thread and the layout options, then applies it in one step. */
  layoutView(scope: string[] | null): void;
  /** Stops a layout in progress; nothing moves. */
  cancelLayout(): void;
  // Creating (in the active view)
  /** Adds an element of `type` (with the specialization `profile`, an id, or the pack kind
   *  `pack`, added on first use) at the pointer or a free spot, named right away; without a
   *  type, opens the element picker there. */
  addElement(type?: ElementTypeName, profile?: string, pack?: PackKind): void;
  addNote(): void;
  addGroup(): void;
  /** Connects from the selected object or connection, or asks which one first. */
  connect(): void;
}

/** A concept, view or folder the action is about: the selection, or a right-clicked item. */
export interface Subject {
  id: string;
  kind: ItemKind;
  name: string;
}

/** What an action acts on. */
export interface ActionContext {
  hasModel: boolean;
  /** The active tab's view. */
  view: ViewData | null;
  /** Selected diagram objects and connections in the active view. */
  selection: string[];
  /** The one selected diagram object, if exactly one is selected. */
  node: ViewNode | null;
  /** The focused concept or view (selected in the tree or on the canvas). */
  subject: Subject | null;
  /** The relationships of the active matrix's selected cell when it has several (and no subject). */
  group: string[] | null;
  tabs: string[];
  /** A right-clicked tab. */
  tab: string | null;
  theme: Theme;
  paper: boolean;
  panes: { sidebar: boolean; inspector: boolean; problems: boolean; specializations: boolean };
  /** The model's specializations (none in the library). */
  profiles: ProfileData[];
  sidebarMode: SidebarMode;
  /** The undo history (all null in the library). */
  history: HistoryState;
  /** Something copied can be pasted. */
  canPaste: boolean;
  /** The active view is being laid out (ELK is running). */
  layingOut: boolean;
  app: AppCommands;
}

export interface Action {
  id: string;
  /** Shown before the label in the palette ("View: Fit"). */
  group: string;
  label: string | ((c: ActionContext) => string);
  /** The action's name where no context applies (the shortcuts panel), when `label` is a
   *  function of the context. */
  name?: string;
  /** Global key bindings: "Mod+K" (⌘ on a Mac, Ctrl elsewhere), "Ctrl+Tab", "Shift+…", "Escape". */
  keys?: string[];
  /** Shown muted after the label, and matched too (a specialization's type). */
  detail?: string;
  /** Hint for a gesture rather than a key ("double-click"). */
  hint?: string;
  /** The keys also work while typing in a field. */
  whileTyping?: boolean;
  icon?: ReactNode;
  checked?(c: ActionContext): boolean;
  /** Whether the action applies now: the palette hides it and menus disable it otherwise. */
  enabled?(c: ActionContext): boolean;
  run(c: ActionContext): void;
}

const hasView = (c: ActionContext) => c.view !== null && c.view.kind === 'archimate';
const concept = (c: ActionContext) => (c.subject && (c.subject.kind === 'element' || c.subject.kind === 'relationship') ? c.subject : null);
/** Selected diagram objects (not connections) in the active view. */
const selectedObjects = (c: ActionContext) => {
  const selected = new Set(c.selection);
  return c.view ? c.view.nodes.filter((n) => selected.has(n.id)) : [];
};

/** Selected connections with bendpoints in the active view. */
const bentConnections = (c: ActionContext) =>
  c.view ? c.view.connections.filter((e) => e.bendpoints.length > 0 && c.selection.includes(e.id)).map((e) => e.id) : [];

/** Keys go to the model tree (it has the focus): its item, not the canvas selection, is acted on. */
const inTree = () => typeof document !== 'undefined' && !!document.activeElement?.closest('.tree');
/** Keys go to a relationship matrix: its selected cell or header is acted on. */
/** A right-clicked matrix, in the sidebar or its tab. */
const onMatrixTab = (c: ActionContext) => !!c.tab && isMatrixTab(c.tab);
const inMatrix = () => typeof document !== 'undefined' && !!document.activeElement?.closest('.matrix');

/** What "Delete from model" deletes: the concepts the selection shows (a view reference stands
 *  for nothing), else (or from the tree) a matrix cell's relationships or the focused concept or
 *  view. */
export function deleteTargets(c: ActionContext): string[] {
  if (c.view && c.selection.length && !inTree()) {
    const ids = new Set<string>();
    for (const n of c.view.nodes) if (c.selection.includes(n.id) && n.concept) ids.add(n.concept);
    for (const e of c.view.connections) if (c.selection.includes(e.id) && e.relationship) ids.add(e.relationship);
    return [...ids];
  }
  const s = c.subject;
  if (!s && c.group) return c.group;
  return s && (s.kind === 'element' || s.kind === 'relationship' || s.kind === 'view') ? [s.id] : [];
}

/** Whether there is something to rename: one selected object or connection, or a subject. */
const renamable = (c: ActionContext) =>
  (inTree() && !!c.subject) ||
  (c.selection.length === 1
    ? !!c.view && (c.view.nodes.some((n) => n.id === c.selection[0] && n.kind !== 'other') || c.view.connections.some((e) => e.id === c.selection[0]))
    : c.selection.length === 0 && !!c.subject && c.subject.kind !== 'other');

/** What Copy and Cut take: the selected objects (Archi copies no connection alone). */
const copyable = (c: ActionContext) => hasView(c) && selectedObjects(c).length > 0 && !inTree();

/** What Duplicate takes: the focused element or view (Archi's tree duplicates only those). */
const duplicable = (c: ActionContext) => (c.subject && (c.subject.kind === 'element' || c.subject.kind === 'view') ? c.subject : null);

/** The selected objects in the order selected: the last is the primary selection. */
const ordered = (c: ActionContext) => {
  const ids = new Set(selectedObjects(c).map((n) => n.id));
  return c.selection.filter((id) => ids.has(id));
};

/** Each object's container in the active view. */
const parents = (c: ActionContext) => new Map(c.view?.nodes.map((n) => [n.id, n.parent]) ?? []);

/** The selected objects (`ids`, in the order selected) less those inside another selected one,
 *  which move with it. */
function outermost(ids: string[], parent: Map<string, string | null>): string[] {
  const selected = new Set(ids);
  const carried = (id: string): boolean => {
    for (let p = parent.get(id); p; p = parent.get(p)) if (selected.has(p)) return true;
    return false;
  };
  return ids.filter((id) => !carried(id));
}

/** Two or more of `ids`, all in one container. */
function siblings(ids: string[], parent: Map<string, string | null>): boolean {
  return ids.length >= 2 && ids.every((id) => parent.get(id) === parent.get(ids[0]));
}

/** Whether Align applies (GEF's `AlignmentAction`): two or more objects in one container, the
 *  primary among them once objects inside a selected one are left out. */
function alignable(c: ActionContext): boolean {
  const ids = ordered(c), parent = parents(c);
  const parts = outermost(ids, parent);
  const primary = ids.at(-1);
  return !!primary && parts.includes(primary) && siblings(parts, parent);
}

/** What Lay out selection arranges: two or more selected objects of one container. */
function layoutSelection(c: ActionContext): string[] | null {
  const parent = parents(c);
  const parts = outermost(ordered(c), parent);
  return hasView(c) && siblings(parts, parent) ? parts : null;
}

/** What Lay out contents arranges: the objects in the one selected object, two or more. */
function contents(c: ActionContext): string[] | null {
  const inside = hasView(c) && c.node ? c.view!.nodes.filter((n) => n.parent === c.node!.id).map((n) => n.id) : [];
  return inside.length >= 2 ? inside : null;
}

const position = (alignment: Alignment, label: string, enabled: (c: ActionContext) => boolean): Action => ({
  id: `position.${alignment}`, group: 'Position', label,
  enabled: (c) => hasView(c) && !inTree() && enabled(c),
  run: (c) => c.app.align(ordered(c), alignment),
});
const matchable = (c: ActionContext) => ordered(c).length >= 2;

const nudge = (id: string, dir: string, dx: number, dy: number, keys: string[]): Action => ({
  id, group: 'Selection', label: `Nudge ${dir}${Math.abs(dx + dy) === 1 ? ' by 1 px' : ''}`, keys,
  enabled: (c) => hasView(c) && selectedObjects(c).length > 0,
  run: (c) => c.app.nudge(dx, dy),
});

export const ACTIONS: Action[] = [
  { id: 'palette.open', group: 'General', label: 'Command palette', keys: ['Mod+K'], whileTyping: true, run: (c) => c.app.openPalette() },
  {
    id: 'goto.open', group: 'General', label: 'Go to element or view…', keys: ['Mod+P'], whileTyping: true,
    enabled: (c) => c.hasModel, run: (c) => c.app.openGoTo(),
  },
  {
    id: 'find.open', group: 'General', label: 'Find and replace…', keys: ['Mod+F'],
    enabled: (c) => c.hasModel, run: (c) => c.app.openFind(),
  },
  { id: 'file.new', group: 'File', label: 'New model', run: (c) => c.app.newModel() },
  { id: 'file.open', group: 'File', label: 'Open model…', keys: ['Mod+O'], run: (c) => c.app.openFile() },
  { id: 'file.sample', group: 'File', label: 'Open the Archisurance sample', run: (c) => c.app.openSample() },
  { id: 'file.close', group: 'File', label: 'Close model', enabled: (c) => c.hasModel, run: (c) => c.app.closeModel() },
  { id: 'file.save', group: 'File', label: 'Save', keys: ['Mod+S'], whileTyping: true, enabled: (c) => c.hasModel, run: (c) => c.app.save() },
  { id: 'file.saveAs', group: 'File', label: 'Save as…', keys: ['Shift+Mod+S'], whileTyping: true, enabled: (c) => c.hasModel, run: (c) => c.app.saveAs() },
  { id: 'file.export', group: 'File', label: 'Export…', enabled: (c) => c.hasModel, run: (c) => c.app.openExport() },
  { id: 'file.exportAgain', group: 'File', label: 'Export again', keys: ['Shift+Mod+E'], enabled: (c) => c.hasModel, run: (c) => c.app.exportAgain() },
  { id: 'edit.copyImage', group: 'Edit', label: 'Copy as image', keys: ['Shift+Mod+C'], enabled: hasView, run: (c) => c.app.copyImage() },

  {
    id: 'edit.undo', group: 'Edit', keys: ['Mod+Z'], name: 'Undo',
    label: (c) => (c.history.undo ? `Undo ${c.history.undo}` : 'Undo'),
    enabled: (c) => !!c.history.undo, run: (c) => c.app.undo(),
  },
  {
    id: 'edit.redo', group: 'Edit', keys: ['Shift+Mod+Z', 'Mod+Y'], name: 'Redo',
    label: (c) => (c.history.redo ? `Redo ${c.history.redo}` : 'Redo'),
    enabled: (c) => !!c.history.redo, run: (c) => c.app.redo(),
  },

  {
    id: 'item.revealInView', group: 'Item', keys: ['Mod+Enter'], name: 'Reveal in a view',
    label: (c) => {
      const s = concept(c);
      return s ? `Reveal “${s.name || 'unnamed'}” in a view` : 'Reveal in view';
    },
    enabled: (c) => {
      const s = concept(c);
      return !!s && c.app.viewsShowing(s.id).length > 0;
    },
    run: (c) => c.app.revealInView(concept(c)!.id),
  },
  {
    id: 'item.revealInTree', group: 'Item', label: 'Reveal in model tree',
    enabled: (c) => c.hasModel && !!c.subject,
    run: (c) => c.app.revealInTree(c.subject!.id),
  },
  {
    id: 'item.openReference', group: 'Item', label: 'Open referenced view', keys: ['Enter'],
    enabled: (c) => !!c.node?.viewRef,
    run: (c) => c.app.openView(c.node!.viewRef!),
  },
  { id: 'edit.rename', group: 'Edit', label: 'Rename', keys: ['Enter', 'F2'], enabled: renamable, run: (c) => c.app.rename(c) },
  {
    id: 'edit.removeFromView', group: 'Edit', keys: ['Backspace', 'Delete'], name: 'Remove from view',
    label: (c) => (c.selection.length > 1 ? `Remove ${c.selection.length} from view` : 'Remove from view'),
    enabled: (c) => hasView(c) && c.selection.length > 0 && !inTree(), run: (c) => c.app.removeFromView(c.selection),
  },
  { id: 'edit.cut', group: 'Edit', label: 'Cut', keys: ['Mod+X'], enabled: copyable, run: (c) => void c.app.copyObjects(true) },
  { id: 'edit.copy', group: 'Edit', label: 'Copy', keys: ['Mod+C'], enabled: copyable, run: (c) => void c.app.copyObjects(false) },
  { id: 'edit.paste', group: 'Edit', label: 'Paste', keys: ['Mod+V'], enabled: (c) => hasView(c) && c.canPaste && !inTree(), run: (c) => c.app.paste() },
  {
    id: 'edit.duplicate', group: 'Edit', keys: ['Mod+D'], name: 'Duplicate',
    label: (c) => {
      const s = duplicable(c);
      return s ? `Duplicate “${s.name || (s.kind === 'view' ? 'unnamed view' : 'unnamed')}”` : 'Duplicate';
    },
    enabled: (c) => !!duplicable(c), run: (c) => c.app.duplicate([duplicable(c)!.id]),
  },
  {
    id: 'edit.deleteBendpoints', group: 'Edit', label: 'Delete bendpoints',
    enabled: (c) => hasView(c) && bentConnections(c).length > 0, run: (c) => c.app.deleteBendpoints(bentConnections(c)),
  },
  {
    // ⌫ in the model tree or a matrix deletes the item from the model (after asking), as in
    // Archi's tree.
    id: 'edit.deleteInTree', group: 'Edit', label: 'Delete from model…', name: 'Delete from model, in the model tree or a matrix', keys: ['Backspace', 'Delete'],
    enabled: (c) => (inTree() || inMatrix()) && deleteTargets(c).length > 0, run: (c) => c.app.deleteFromModel(deleteTargets(c)),
  },
  {
    id: 'edit.deleteFromModel', group: 'Edit', keys: ['Mod+Backspace', 'Mod+Delete'],
    label: 'Delete from model…',
    enabled: (c) => c.hasModel && deleteTargets(c).length > 0, run: (c) => c.app.deleteFromModel(deleteTargets(c)),
  },
  {
    id: 'item.copyName', group: 'Item', label: 'Copy name',
    enabled: (c) => !!c.subject?.name,
    run: (c) => c.app.copy(c.subject!.name, 'Name'),
  },
  {
    id: 'item.copyId', group: 'Item', label: 'Copy id',
    enabled: (c) => !!c.subject,
    run: (c) => c.app.copy(c.subject!.id, 'Id'),
  },

  {
    id: 'create.element', group: 'Create', label: 'Add element…', keys: ['E'], hint: 'double-click',
    enabled: hasView, run: (c) => c.app.addElement(),
  },
  { id: 'create.note', group: 'Create', label: 'Add note', keys: ['N'], enabled: hasView, run: (c) => c.app.addNote() },
  { id: 'create.group', group: 'Create', label: 'Add group', keys: ['G'], enabled: hasView, run: (c) => c.app.addGroup() },
  {
    id: 'create.connect', group: 'Create', keys: ['R'], name: 'Connect…', hint: 'drag from the knob',
    label: (c) => (c.selection.length === 1 ? 'Connect from the selection…' : 'Connect…'),
    enabled: hasView, run: (c) => c.app.connect(),
  },
  {
    id: 'create.view', group: 'Create', label: 'New view',
    enabled: (c) => c.hasModel, run: (c) => c.app.newView(c.subject?.kind === 'folder' ? c.subject.id : undefined),
  },
  { id: 'create.matrix', group: 'Create', label: 'New relationship matrix', enabled: (c) => c.hasModel, run: (c) => c.app.newMatrix() },
  // A saved matrix's, from its menu in the sidebar or on its tab.
  { id: 'matrix.rename', group: 'Matrix', label: 'Rename', enabled: onMatrixTab, run: (c) => c.app.renameMatrix(c.tab!) },
  { id: 'matrix.duplicate', group: 'Matrix', label: 'Duplicate', enabled: onMatrixTab, run: (c) => c.app.duplicateMatrix(c.tab!) },
  { id: 'matrix.delete', group: 'Matrix', label: 'Delete matrix', enabled: onMatrixTab, run: (c) => c.app.deleteMatrix(c.tab!) },
  { id: 'create.importSpecializations', group: 'Create', label: 'Import specializations…', enabled: (c) => c.hasModel, run: (c) => c.app.importSpecializations() },

  // Archi's View › Position, on the selection's primary object (the last selected).
  position('left', 'Align left', alignable),
  position('center', 'Align center', alignable),
  position('right', 'Align right', alignable),
  position('top', 'Align top', alignable),
  position('middle', 'Align middle', alignable),
  position('bottom', 'Align bottom', alignable),
  position('matchWidth', 'Match width', matchable),
  position('matchHeight', 'Match height', matchable),
  position('matchSize', 'Match size', matchable),
  position('defaultSize', 'Default size', (c) => ordered(c).length > 0),
  {
    id: 'view.layout', group: 'View', label: 'Lay out view', keys: ['Shift+Mod+L'],
    enabled: (c) => hasView(c) && c.view!.nodes.length > 0 && !c.layingOut, run: (c) => c.app.layoutView(null),
  },
  { id: 'view.layoutSelection', group: 'View', label: 'Lay out selection', enabled: (c) => !c.layingOut && !!layoutSelection(c), run: (c) => c.app.layoutView(layoutSelection(c)) },
  { id: 'view.layoutContents', group: 'View', label: 'Lay out contents', enabled: (c) => !c.layingOut && !!contents(c), run: (c) => c.app.layoutView(contents(c)) },
  // Before Clear selection, which Esc also does.
  { id: 'view.cancelLayout', group: 'View', label: 'Cancel layout', keys: ['Escape'], enabled: (c) => c.layingOut, run: (c) => c.app.cancelLayout() },
  { id: 'view.fit', group: 'View', label: 'Fit to window', keys: ['Mod+0'], enabled: hasView, run: (c) => c.app.fit() },
  { id: 'view.actualSize', group: 'View', label: 'Actual size (100%)', keys: ['Mod+1'], enabled: hasView, run: (c) => c.app.zoomTo(1) },
  { id: 'view.zoomIn', group: 'View', label: 'Zoom in', keys: ['Mod+=', 'Mod++'], enabled: hasView, run: (c) => c.app.zoomBy(1) },
  { id: 'view.zoomOut', group: 'View', label: 'Zoom out', keys: ['Mod+-'], enabled: hasView, run: (c) => c.app.zoomBy(-1) },
  {
    id: 'view.paper', group: 'View', label: 'Paper: show this view light, with its exact colours',
    checked: (c) => c.paper, enabled: (c) => hasView(c) && c.theme === 'dark', run: (c) => c.app.togglePaper(),
  },
  { id: 'selection.all', group: 'Selection', label: 'Select all', keys: ['Mod+A'], enabled: hasView, run: (c) => c.app.selectAll() },
  nudge('selection.left', 'left', -12, 0, ['ArrowLeft']),
  nudge('selection.right', 'right', 12, 0, ['ArrowRight']),
  nudge('selection.up', 'up', 0, -12, ['ArrowUp']),
  nudge('selection.down', 'down', 0, 12, ['ArrowDown']),
  nudge('selection.left1', 'left', -1, 0, ['Shift+ArrowLeft']),
  nudge('selection.right1', 'right', 1, 0, ['Shift+ArrowRight']),
  nudge('selection.up1', 'up', 0, -1, ['Shift+ArrowUp']),
  nudge('selection.down1', 'down', 0, 1, ['Shift+ArrowDown']),
  {
    id: 'selection.clear', group: 'Selection', label: 'Clear selection', keys: ['Escape'],
    enabled: (c) => c.selection.length > 0, run: (c) => c.app.clearSelection(),
  },

  { id: 'tab.next', group: 'Tabs', label: 'Next tab', keys: ['Ctrl+Tab'], enabled: (c) => c.tabs.length > 1, run: (c) => c.app.cycleTab(1) },
  { id: 'tab.previous', group: 'Tabs', label: 'Previous tab', keys: ['Shift+Ctrl+Tab'], enabled: (c) => c.tabs.length > 1, run: (c) => c.app.cycleTab(-1) },
  {
    id: 'tab.close', group: 'Tabs', label: 'Close tab', hint: 'middle-click',
    enabled: (c) => !!(c.tab ?? c.view), run: (c) => c.app.closeTab(c.tab ?? c.view!.id),
  },
  {
    id: 'tab.closeOthers', group: 'Tabs', label: 'Close other tabs',
    enabled: (c) => c.tabs.length > 1 && !!(c.tab ?? c.view), run: (c) => c.app.closeOtherTabs(c.tab ?? c.view!.id),
  },

  {
    id: 'layout.sidebar', group: 'Layout', keys: ['Mod+\\'], whileTyping: true, name: 'Show or hide the sidebar',
    label: (c) => (c.panes.sidebar ? 'Hide sidebar' : 'Show sidebar'), enabled: (c) => c.hasModel, run: (c) => c.app.toggleSidebar(),
  },
  {
    id: 'layout.inspector', group: 'Layout', keys: ['Mod+I'], whileTyping: true, name: 'Show or hide the inspector',
    label: (c) => (c.panes.inspector ? 'Hide inspector' : 'Show inspector'), enabled: (c) => c.hasModel, run: (c) => c.app.toggleInspector(),
  },
  {
    id: 'layout.problems', group: 'Layout', name: 'Show or hide problems',
    label: (c) => (c.panes.problems ? 'Hide problems' : 'Show problems'), enabled: (c) => c.hasModel, run: (c) => c.app.toggleProblems(),
  },
  {
    id: 'layout.specializations', group: 'Layout', name: 'Manage specializations',
    label: (c) => (c.panes.specializations ? 'Hide specializations' : 'Manage specializations'), enabled: (c) => c.hasModel, run: (c) => c.app.toggleSpecializations(),
  },
  {
    id: 'layout.views', group: 'Layout', label: 'Sidebar: views', keys: ['Mod+Shift+V'],
    checked: (c) => c.sidebarMode === 'views', enabled: (c) => c.hasModel, run: (c) => c.app.setSidebarMode('views'),
  },
  {
    id: 'layout.model', group: 'Layout', label: 'Sidebar: model tree', keys: ['Mod+Shift+M'],
    checked: (c) => c.sidebarMode === 'model', enabled: (c) => c.hasModel, run: (c) => c.app.setSidebarMode('model'),
  },
  {
    id: 'layout.matrices', group: 'Layout', label: 'Sidebar: matrices', keys: ['Mod+Shift+X'],
    checked: (c) => c.sidebarMode === 'matrices', enabled: (c) => c.hasModel, run: (c) => c.app.setSidebarMode('matrices'),
  },

  { id: 'theme.light', group: 'Theme', label: 'Light theme', run: (c) => c.app.setTheme('light') },
  { id: 'theme.dark', group: 'Theme', label: 'Dark theme', run: (c) => c.app.setTheme('dark') },
  { id: 'theme.system', group: 'Theme', label: 'Follow the system theme', run: (c) => c.app.setTheme('system') },
  { id: 'help.shortcuts', group: 'Help', label: 'Keyboard shortcuts', keys: ['Mod+/'], whileTyping: true, run: (c) => c.app.openShortcuts() },
  { id: 'help.notation', group: 'Help', label: 'Show notation sheet', run: (c) => c.app.showNotationSheet() },
  { id: 'help.about', group: 'Help', label: 'About strata', run: (c) => c.app.openAbout() },
];

export const isEnabled = (a: Action, c: ActionContext) => a.enabled?.(c) ?? true;
/** The action's name without a context (the shortcuts panel). */
export const nameOf = (a: Action) => a.name ?? (typeof a.label === 'string' ? a.label : a.id);
export const labelOf = (a: Action, c: ActionContext) => (typeof a.label === 'function' ? a.label(c) : a.label);

const byId = new Map(ACTIONS.map((a) => [a.id, a] as const));

/** One "New <type>" action per element type, for the palette and the dock: added once the
 *  metamodel is known. Only the types the active view's viewpoint allows are enabled. */
export function addTypeActions(mm: Metamodel) {
  for (const t of mm.elements) {
    const id = `create.type.${t.name}`;
    if (byId.has(id)) continue;
    const a: Action = {
      id, group: 'Create', label: `New ${t.label}`,
      enabled: (c) => hasView(c) && allowsElement(mm, c.view, t.name),
      run: (c) => c.app.addElement(t.name),
    };
    ACTIONS.push(a);
    byId.set(id, a);
  }
}

/** A "New <name>" action for a kind of `type`, enabled where its type is. */
function kindAction(mm: Metamodel, id: string, name: string, type: string, detail: (label: string) => string, run: Action['run']): Action[] {
  const t = mm.elements.find((e) => e.name === type);
  return t ? [{ id, group: 'Create', label: `New ${name}`, detail: detail(t.label), enabled: (c) => hasView(c) && allowsElement(mm, c.view, t.name), run }] : [];
}

/** One "New <specialization>" action per element specialization of the model, for the palette:
 *  "New Azure Function", its type as the detail. */
export const profileActions = (mm: Metamodel, c: ActionContext): Action[] =>
  c.profiles.flatMap((p) => kindAction(mm, `create.profile.${p.id}`, p.name, p.conceptType, (l) => l, (c) => c.app.addElement(p.conceptType as ElementTypeName, p.id)));

/** One "New <kind>" action per kind of the bundled packs the model does not have yet, its pack
 *  after the type ("Node · Azure"); the palette offers them only to a search, as there are many. */
export const packActions = (mm: Metamodel, c: ActionContext, packs: Pack[]): Action[] =>
  packs.flatMap((pack) => pack.kinds.filter((k) => !inModel(k, c.profiles)).flatMap((k) =>
    kindAction(mm, `create.pack.${pack.id}.${k.conceptType}.${k.name}`, k.name, k.conceptType, (l) => `${l} · ${pack.manifest.name}`, (c) => c.app.addElement(k.conceptType as ElementTypeName, undefined, k))));

export const action = (id: string) => {
  const a = byId.get(id);
  if (!a) throw new Error(`unknown action ${id}`);
  return a;
};

/** A key as shown to the user: "⌘\" on a Mac, "Ctrl+\" elsewhere. */
export function keyLabel(key: string): string {
  const parts = key.split('+');
  // "Mod++" splits into ["Mod", "", ""].
  const k = key.endsWith('++') ? '+' : parts.pop()!;
  const mods = key.endsWith('++') ? parts.slice(0, -2) : parts;
  const name = ({ Backspace: '⌫', Delete: '⌦', Enter: '↵', Escape: 'Esc', Tab: 'Tab', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' } as Record<string, string>)[k] ?? k.toUpperCase();
  if (isMac) return mods.map((p) => ({ Shift: '⇧', Mod: '⌘', Ctrl: '⌃', Alt: '⌥' })[p] ?? p).join('') + name;
  return [...mods.map((p) => (p === 'Mod' ? 'Ctrl' : p)), name].join('+');
}

/** Shortcut hint of an action (its first key), or its gesture hint. */
export function hintOf(a: Action | string): string | undefined {
  const act = typeof a === 'string' ? action(a) : a;
  if (act.keys?.[0]) return keyLabel(act.keys[0]);
  return act.hint;
}

/** Whether a keydown matches a binding like "Shift+Mod+Z". Mod is ⌘ on a Mac and Ctrl
 *  elsewhere; Ctrl is the Control key itself. */
export function matchesKey(e: KeyboardEvent, key: string): boolean {
  const plus = key.endsWith('++');
  const parts = key.split('+');
  const k = plus ? '+' : parts.pop()!;
  const mods = plus ? parts.slice(0, -2) : parts;
  const mod = mods.includes('Mod'), ctrl = mods.includes('Ctrl'), shift = mods.includes('Shift'), alt = mods.includes('Alt');
  const wantMeta = isMac ? mod : false;
  const wantCtrl = isMac ? ctrl : mod || ctrl;
  if (e.metaKey !== wantMeta || e.ctrlKey !== wantCtrl || e.altKey !== alt) return false;
  // Shifted characters (+, punctuation) are told apart by e.key itself.
  if ((mod || ctrl || k.length > 1) && e.shiftKey !== shift) return false;
  return e.key?.toLowerCase() === k.toLowerCase(); // autofill sends keydowns without a key
}

/** The enabled action bound to this key, if any. */
export function actionForKey(e: KeyboardEvent, c: ActionContext, typing: boolean): Action | undefined {
  return ACTIONS.find((a) => (!typing || a.whileTyping) && a.keys?.some((k) => matchesKey(e, k)) && isEnabled(a, c));
}

/** A menu entry: an action id, a separator, or a submenu. */
export type MenuSpec = string | '-' | { label: string; items: MenuSpec[] | ((c: ActionContext) => MenuItem[]) };

/** Right-click menus, by target. */
/** The Position submenu of the canvas menus, as Archi's. */
const POSITION: MenuSpec = {
  label: 'Position',
  items: [
    'position.left', 'position.center', 'position.right', '-', 'position.top', 'position.middle', 'position.bottom', '-',
    'position.matchWidth', 'position.matchHeight', 'position.matchSize', '-', 'position.defaultSize',
  ],
};

export const MENUS = {
  node: ['edit.rename', 'create.connect', 'item.openReference', 'item.revealInTree', '-', 'edit.cut', 'edit.copy', 'edit.paste', '-', 'edit.removeFromView', 'edit.deleteFromModel', '-', POSITION, 'view.layoutSelection', 'view.layoutContents', '-', 'item.copyName', 'item.copyId'],
  edge: ['edit.rename', 'create.connect', 'item.revealInTree', '-', 'edit.deleteBendpoints', '-', 'edit.removeFromView', 'edit.deleteFromModel', '-', 'item.copyName', 'item.copyId'],
  pane: ['create.element', 'create.note', 'create.group', '-', 'edit.undo', 'edit.redo', '-', 'edit.paste', '-', 'view.layout', '-', 'view.fit', 'view.actualSize', '-', 'selection.all', '-', 'view.paper', '-', 'edit.copyImage', 'file.export'],
  tree: [
    'edit.rename',
    'item.revealInView',
    { label: 'Reveal in view', items: (c) => revealItems(c) },
    '-', 'edit.duplicate', 'edit.deleteFromModel',
    '-', 'item.copyName', 'item.copyId',
  ],
  /** The Views folder and its folders. */
  viewsFolder: ['create.view', '-', 'edit.rename', '-', 'item.copyName', 'item.copyId'],
  tab: ['tab.close', 'tab.closeOthers', '-', 'view.paper'],
  /** A saved matrix, in the sidebar's list. */
  matrix: ['matrix.rename', 'matrix.duplicate', '-', 'matrix.delete'],
  matrixTab: ['tab.close', 'tab.closeOthers', '-', 'matrix.rename', 'matrix.duplicate', 'matrix.delete'],
} satisfies Record<string, MenuSpec[]>;

/** One entry per view showing the subject concept. */
function revealItems(c: ActionContext): MenuItem[] {
  const s = concept(c);
  if (!s) return [];
  return c.app.viewsShowing(s.id).map((v) => ({ label: v.name || 'Unnamed view', action: () => c.app.revealInView(s.id, v.id) }));
}

/** Builds a context menu whose items run their actions on `c`. A submenu whose items are all
 *  disabled is disabled itself; an action that does not apply is left out when `hide` is set. */
export function buildMenu(spec: MenuSpec[], c: ActionContext): MenuItem[] {
  const build = (specs: MenuSpec[]): MenuItem[] => specs.map((s): MenuItem => {
    if (s === '-') return { separator: true };
    if (typeof s === 'object') {
      const items = typeof s.items === 'function' ? s.items(c) : build(s.items);
      return { label: s.label, items, disabled: items.every((i) => 'separator' in i || i.disabled) };
    }
    const a = action(s);
    return {
      label: labelOf(a, c),
      hint: hintOf(a),
      checked: a.checked?.(c),
      icon: a.icon,
      disabled: !isEnabled(a, c),
      action: () => a.run(c),
    };
  });
  // No separator first, last or twice in a row.
  return build(spec).filter((item, i, all) => !('separator' in item) || (i > 0 && i < all.length - 1 && !('separator' in all[i - 1])));
}
