// The app's action registry (umlaut's pattern). The command palette lists these, the global
// keyboard shortcuts dispatch to them and the right-click menus are built from them, so a label
// or shortcut is written once. To add a feature: add its actions to ACTIONS (and the commands
// they need to AppCommands, implemented in Workspace.tsx or App.tsx), then put their ids in
// MENUS where they belong.
import type { ReactNode } from 'react';
import type { MenuItem } from './ContextMenu';
import type { ItemKind, ViewData, ViewNode } from './model';
import type { Theme, ThemeSetting } from './theme';

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Whether keys typed at `t` go into a text field. */
export const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');

/** What the app can do. Actions call these; they never reach into components. */
export interface AppCommands {
  openFile(): void;
  openSample(): void;
  closeModel(): void;
  openPalette(): void;
  openGoTo(): void;
  showNotationSheet(): void;
  setTheme(s: ThemeSetting): void;
  // Panes
  toggleSidebar(): void;
  toggleInspector(): void;
  toggleProblems(): void;
  setSidebarMode(mode: 'views' | 'model'): void;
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
  tabs: string[];
  /** A right-clicked tab. */
  tab: string | null;
  theme: Theme;
  paper: boolean;
  panes: { sidebar: boolean; inspector: boolean; problems: boolean };
  sidebarMode: 'views' | 'model';
  app: AppCommands;
}

export interface Action {
  id: string;
  /** Shown before the label in the palette ("View: Fit"). */
  group: string;
  label: string | ((c: ActionContext) => string);
  /** Global key bindings: "Mod+K" (⌘ on a Mac, Ctrl elsewhere), "Ctrl+Tab", "Shift+…", "Escape". */
  keys?: string[];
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

export const ACTIONS: Action[] = [
  { id: 'palette.open', group: 'General', label: 'Command palette', keys: ['Mod+K'], whileTyping: true, run: (c) => c.app.openPalette() },
  {
    id: 'goto.open', group: 'General', label: 'Go to element or view…', keys: ['Mod+P'], whileTyping: true,
    enabled: (c) => c.hasModel, run: (c) => c.app.openGoTo(),
  },
  { id: 'file.open', group: 'File', label: 'Open model…', keys: ['Mod+O'], run: (c) => c.app.openFile() },
  { id: 'file.sample', group: 'File', label: 'Open the Archisurance sample', run: (c) => c.app.openSample() },
  { id: 'file.close', group: 'File', label: 'Close model', enabled: (c) => c.hasModel, run: (c) => c.app.closeModel() },

  {
    id: 'item.revealInView', group: 'Item', keys: ['Mod+Enter'],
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

  { id: 'view.fit', group: 'View', label: 'Fit to window', keys: ['Mod+0'], enabled: hasView, run: (c) => c.app.fit() },
  { id: 'view.actualSize', group: 'View', label: 'Actual size (100%)', keys: ['Mod+1'], enabled: hasView, run: (c) => c.app.zoomTo(1) },
  { id: 'view.zoomIn', group: 'View', label: 'Zoom in', keys: ['Mod+=', 'Mod++'], enabled: hasView, run: (c) => c.app.zoomBy(1) },
  { id: 'view.zoomOut', group: 'View', label: 'Zoom out', keys: ['Mod+-'], enabled: hasView, run: (c) => c.app.zoomBy(-1) },
  {
    id: 'view.paper', group: 'View', label: 'Paper: show this view light, with its exact colours',
    checked: (c) => c.paper, enabled: (c) => hasView(c) && c.theme === 'dark', run: (c) => c.app.togglePaper(),
  },
  { id: 'selection.all', group: 'Selection', label: 'Select all', keys: ['Mod+A'], enabled: hasView, run: (c) => c.app.selectAll() },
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
    id: 'layout.sidebar', group: 'Layout', keys: ['Mod+\\'], whileTyping: true,
    label: (c) => (c.panes.sidebar ? 'Hide sidebar' : 'Show sidebar'), enabled: (c) => c.hasModel, run: (c) => c.app.toggleSidebar(),
  },
  {
    id: 'layout.inspector', group: 'Layout', keys: ['Mod+I'], whileTyping: true,
    label: (c) => (c.panes.inspector ? 'Hide inspector' : 'Show inspector'), enabled: (c) => c.hasModel, run: (c) => c.app.toggleInspector(),
  },
  {
    id: 'layout.problems', group: 'Layout',
    label: (c) => (c.panes.problems ? 'Hide problems' : 'Show problems'), enabled: (c) => c.hasModel, run: (c) => c.app.toggleProblems(),
  },
  {
    id: 'layout.views', group: 'Layout', label: 'Sidebar: views', keys: ['Mod+Shift+V'],
    checked: (c) => c.sidebarMode === 'views', enabled: (c) => c.hasModel, run: (c) => c.app.setSidebarMode('views'),
  },
  {
    id: 'layout.model', group: 'Layout', label: 'Sidebar: model tree', keys: ['Mod+Shift+M'],
    checked: (c) => c.sidebarMode === 'model', enabled: (c) => c.hasModel, run: (c) => c.app.setSidebarMode('model'),
  },

  { id: 'theme.light', group: 'Theme', label: 'Light theme', run: (c) => c.app.setTheme('light') },
  { id: 'theme.dark', group: 'Theme', label: 'Dark theme', run: (c) => c.app.setTheme('dark') },
  { id: 'theme.system', group: 'Theme', label: 'Follow the system theme', run: (c) => c.app.setTheme('system') },
  { id: 'help.notation', group: 'Help', label: 'Show notation sheet', run: (c) => c.app.showNotationSheet() },
];

export const isEnabled = (a: Action, c: ActionContext) => a.enabled?.(c) ?? true;
export const labelOf = (a: Action, c: ActionContext) => (typeof a.label === 'function' ? a.label(c) : a.label);

const byId = new Map(ACTIONS.map((a) => [a.id, a] as const));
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
  const name = ({ Backspace: '⌫', Delete: '⌦', Enter: '↵', Escape: 'Esc', Tab: 'Tab' } as Record<string, string>)[k] ?? k.toUpperCase();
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
export const MENUS = {
  node: ['item.revealInTree', 'item.openReference', '-', 'item.copyName', 'item.copyId'],
  edge: ['item.revealInTree', '-', 'item.copyName', 'item.copyId'],
  pane: ['view.fit', 'view.actualSize', '-', 'selection.all', '-', 'view.paper'],
  tree: [
    'item.revealInView',
    { label: 'Reveal in view', items: (c) => revealItems(c) },
    '-', 'item.copyName', 'item.copyId',
  ],
  tab: ['tab.close', 'tab.closeOthers', '-', 'view.paper'],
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
