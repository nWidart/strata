// An open model: toolbar, sidebar tree, tab strip, canvas, inspector and problems (PLAN.md
// §4). The state the panes share lives in a small store (workspaceState.ts); the actions in
// actions.ts run the commands implemented here. Every edit goes through `run`, which hands the
// command to the core and applies its outcome here: the core says what changed (its delta), the
// caches drop what it names, and the selection, tabs and focus follow.
import { Tabs as SidebarTabs } from '@base-ui/react/tabs';
import { Toolbar } from '@base-ui/react/toolbar';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import { MENUS, action, buildMenu, hintOf, isEnabled, isTyping, type ActionContext, type AppCommands, type MenuSpec, type Subject } from './actions';
import { ToolButton } from './toolbar';
import { Canvas, type CanvasApi, type CanvasTarget } from './Canvas';
import { clipboard, SNAPSHOT_MIME } from './clipboard';
import { ContextMenu, type MenuState } from './ContextMenu';
import { Dialog } from './Dialog';
import type { OpenModel } from './core';
import { FindReplace, type FindScope } from './FindReplace';
import { GoTo } from './GoTo';
import { revealLabel, type Host, type OpenedFile } from './host';
import { ExportDialog } from './ExportDialog';
import { fitScope, loadRemembered, pngForClipboard, runExport, type ExportResult } from './exporting';
import { viewName } from './imageExport';
import type { ToastAction } from './toast';
import { ElementPicker } from './ElementPicker';
import { BackIcon, CheckCircleIcon, DiagramIcon, ErrorIcon, InspectorIcon, PaperIcon, RedoIcon, SearchIcon, SidebarIcon, UndoIcon, WarningIcon } from './icons';
import { Inspector } from './Inspector';
import { keepLayoutOptions, layoutView, loadLayoutOptions, topOf } from './layout';
import { defaultMatrix, folderName, freeMatrixName, isMatrixTab, MATRIX_KEY, matrixTab, matrixTitle, matrixValue, newMatrixId, matrixName, savedMatrices, type SavedMatrix } from './matrix';
import { MatrixList } from './MatrixList';
import { MatrixPane } from './MatrixPane';
import { viewpointName } from './viewpoints';
import type { Command, DeleteImpact, FindHit, HistoryState, Metamodel, Outcome, Problem, ProfilePick, SearchHit, TreeItem, ViewData } from './model';
import { ModelTree, subjectOf } from './ModelTree';
import { overlayOpen } from './overlay';
import { ProblemsPanel } from './Problems';
import { pickImageFile, SpecializationsPanel } from './Specializations';
import { ImportSpecializationsDialog } from './ImportSpecializations';
import { usePane, Splitter, BottomPanel } from './Splitter';
import { useStore } from './store';
import { Tabs } from './Tabs';
import { ThemeToggle } from './ThemeToggle';
import { useTheme } from './theme';
import { createWorkspaceStore, useModelRev, WorkspaceContext, type SidebarMode, type Workspace as WorkspaceValue, type WorkspaceState } from './workspaceState';

/** What App shares with the workspace: its own commands, and a way to read the context. */
export interface WorkspaceHandle {
  context(): ActionContext;
  /** Tabs and selection to restore after a reload. */
  snapshot(): Pick<WorkspaceState, 'tabs' | 'active' | 'sidebarMode' | 'expanded' | 'paper'>;
}

type Base = Pick<AppCommands, 'openFile' | 'openSample' | 'newModel' | 'closeModel' | 'openPalette' | 'openShortcuts' | 'openAbout' | 'showNotationSheet' | 'setTheme' | 'copy' | 'save' | 'saveAs'> & {
  toast(message: string, action?: ToastAction): void;
  host: Host;
};

export function Workspace({ model, mm, file, base, history, handle, restore, at, onTitle }: {
  model: OpenModel;
  mm: Metamodel;
  file: OpenedFile;
  base: Base;
  history: HistoryState;
  handle: MutableRefObject<WorkspaceHandle | null>;
  restore?: ReturnType<WorkspaceHandle['snapshot']>;
  /** A view to open, or an element to show as Go to shows it (in a view showing it, else in the
   *  tree), on opening. */
  at?: string;
  onTitle(title: string): void;
}) {
  /** Whether a tab still has something to show: a view, or a matrix saved in the model. */
  const isOpenable = useCallback((t: string) => !!model.view(t) || savedMatrices(model).has(t), [model]);
  const store = useMemo(() => {
    const s = createWorkspaceStore();
    if (restore) s.set({ ...restore, tabs: restore.tabs.filter(isOpenable), active: restore.active && isOpenable(restore.active) ? restore.active : null });
    s.set({ layout: loadLayoutOptions(model.summary.id) });
    return s;
  }, [model, restore, isOpenable]);
  useEffect(() => keepLayoutOptions(store, model.summary.id), [model, store]);
  const seq = useRef(0);
  useModelRev(model);

  /** Applies a command's (or undo's) outcome: drops what was removed from the selection, the
   *  tabs and the inspector, and brings forward the view an undo or redo changed. */
  const applyOutcome = useCallback((o: Outcome, focus: boolean) => {
    const removed = new Set(o.delta.removed);
    const s = store.get();
    // A tab closes when what it shows goes: a view, or a matrix's property.
    let tabs = s.tabs.filter(isOpenable);
    let active = s.active && tabs.includes(s.active) ? s.active : tabs[0] ?? null;
    if (focus && o.delta.focus && model.view(o.delta.focus)) {
      if (!tabs.includes(o.delta.focus)) tabs = [...tabs, o.delta.focus];
      active = o.delta.focus;
    }
    let subject = s.subject && removed.has(s.subject.id) ? null : s.subject;
    if (subject && o.delta.upserted.includes(subject.id)) {
      const id = subject.id;
      let name = model.concept(id)?.name ?? model.view(id)?.name;
      if (name === undefined && subject.kind === 'folder') name = folderName(model, id);
      if (name !== undefined) subject = { ...subject, name };
    }
    store.set({
      tabs,
      active,
      selection: active === s.active ? s.selection.filter((id) => !removed.has(id)) : [],
      subject,
      renaming: null,
    });
    for (const d of o.diagnostics ?? []) base.toast(d);
  }, [model, store, base, isOpenable]);

  /** Runs a command; refusals become a toast. */
  const run = useCallback((command: Command): Outcome | null => {
    try {
      const o = model.execute(command);
      applyOutcome(o, false);
      return o;
    } catch (e) {
      base.toast(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [model, applyOutcome, base]);

  const undo = useCallback(() => {
    const o = model.undo();
    if (o) applyOutcome(o, true);
  }, [model, applyOutcome]);
  const ws: WorkspaceValue = useMemo(() => ({ model, mm, store, run, undo, toast: base.toast }), [model, mm, store, run, undo, base]);
  const [deleting, setDeleting] = useState<{ ids: string[]; impact: DeleteImpact } | null>(null);
  const { theme } = useTheme();
  const sidebar = usePane({ key: 'strata.sidebar', width: 280, min: 220, max: 480, overlays: '(max-width: 760px)', selector: '.sidebar' });
  const inspector = usePane({ key: 'strata.inspector', width: 320, min: 260, max: 520, overlays: '(max-width: 1100px)', selector: '.inspector-wrap' });
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [specsOpen, setSpecsOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [goto, setGoto] = useState(false);
  /** Find and replace: open (a new key each time ⌘F opens it afresh). */
  const [finding, setFinding] = useState<number | null>(null);
  /** "Create element “X”" from ⌘P with no view open: the picker, then the element in the model. */
  const [modelPicker, setModelPicker] = useState<string | null>(null);
  const canvasArea = useRef<HTMLDivElement>(null);
  const canvas = useRef<CanvasApi | null>(null);
  /** The layout in progress, to stop it. */
  const layout = useRef<AbortController | null>(null);
  useEffect(() => () => layout.current?.abort(), []);
  const [canPaste, setCanPaste] = useState(() => clipboard.get() !== null);

  const active = useStore(store, (s) => s.active);
  const mode = useStore(store, (s) => s.sidebarMode);
  const selection = useStore(store, (s) => s.selection);
  const view: ViewData | null = active ? model.view(active) : null;
  const matrices = savedMatrices(model);
  // `context()` below reads these too: render again when they change, so the actions it gives
  // the canvas and its toolbars are current (a finished layout enables Lay out view again).
  useStore(store, (s) => s.layingOut);
  useStore(store, (s) => s.paper);
  useStore(store, (s) => s.tabs);
  useStore(store, (s) => s.subject);
  useStore(store, (s) => s.group);
  const matrix = active ? matrices.get(active)?.matrix : undefined;
  /** The active tab's name, view or matrix. */
  const tabName = view ? view.name || 'Unnamed view' : matrix ? matrixName(matrix) : null;
  const report = useProblems(model);
  const problemCount = report.errors + report.warnings;
  // Saved: nothing to write. A model with no place yet (an example, a file the browser was
  // handed) always offers to save, which keeps it somewhere.
  const unsaved = history.dirty || !file.path;
  const summary = model.summary;

  // The window is named after the file, as document windows are (so Save As renames it), with
  // the open view before it; the toolbar shows the model's own name.
  useEffect(() => {
    const doc = fileTitle(file.name);
    onTitle(tabName ? `${tabName} — ${doc}` : doc);
  }, [tabName, file.name, onTitle]);

  const conceptViews = useCallback((id: string) => (model.concept(id)?.views ?? []).map((v) => ({ id: v.id, name: v.name })), [model]);

  /** The diagram objects and connections showing a concept in a view. */
  const occurrences = useCallback((v: ViewData, conceptId: string) => [
    ...v.nodes.filter((n) => n.concept === conceptId).map((n) => n.id),
    ...v.connections.filter((c) => c.relationship === conceptId && !c.hidden).map((c) => c.id),
  ], []);

  /** Opens a view's or a saved matrix's tab (after the active one), or brings it forward. */
  const openView = useCallback((id: string) => {
    const matrix = savedMatrices(model).has(id);
    if (!matrix && !model.view(id)) return;
    store.set((s) => ({
      tabs: s.tabs.includes(id) ? s.tabs : [...s.tabs.slice(0, s.active ? s.tabs.indexOf(s.active) + 1 : s.tabs.length), id, ...s.tabs.slice(s.active ? s.tabs.indexOf(s.active) + 1 : s.tabs.length)],
      active: id,
      selection: s.active === id ? s.selection : [],
      ...(matrix && s.active !== id ? { subject: null, group: null } : {}),
    }));
  }, [model, store]);

  /** Saves a matrix in the model as a new property, opens it and names it in the sidebar. */
  const addMatrix = (m: SavedMatrix) => {
    setMenu(null);
    if (!run({ type: 'addProperty', id: model.summary.id, key: MATRIX_KEY, value: matrixValue(m) })) return;
    const tab = matrixTab(m.id);
    openView(tab);
    nameMatrix(tab, true);
  };

  /** Puts a saved matrix's name in edit in the sidebar's list. */
  const nameMatrix = (tab: string, created?: boolean) => {
    sidebar.setPane((p) => ({ ...p, open: true }));
    store.set({ sidebarMode: 'matrices', renaming: { id: tab, where: 'matrices', created } });
  };

  /** Changes a saved matrix's name or settings: one undo step, nothing when it is unchanged. */
  const updateMatrix = (tab: string, patch: Partial<SavedMatrix>) => {
    const e = savedMatrices(model).get(tab);
    if (!e) return;
    const value = matrixValue({ ...e.matrix, ...patch });
    if (value !== model.summary.properties[e.index]?.value) run({ type: 'setProperty', id: model.summary.id, index: e.index, key: MATRIX_KEY, value });
  };

  /** Whether a folder is the Views folder or one in it. */
  const inViews = (folder: string) => {
    const views = model.folderChildren(null)?.find((f) => f.type === 'diagrams')?.id;
    return !!views && (folder === views || model.locate(folder)?.[0] === views);
  };

  /** Switches the sidebar; the model tree opens on the focused concept. */
  const setMode = (m: SidebarMode) => {
    const s = store.get();
    const concept = s.subject && (s.subject.kind === 'element' || s.subject.kind === 'relationship');
    store.set({ sidebarMode: m, ...(m === 'model' && concept && s.sidebarMode !== m ? { treeReveal: { id: s.subject!.id, seq: ++seq.current } } : {}) });
  };

  /** The active view when it is an ArchiMate view, and the objects selected in it. */
  const exportView = view?.kind === 'archimate' ? view : null;
  const selectedObjects = useMemo(() => {
    const ids = new Set(selection);
    return exportView ? exportView.nodes.filter((n) => ids.has(n.id)).map((n) => n.id) : [];
  }, [exportView, selection]);
  /** Says where an export went: a download, or a file to show in the file manager. */
  const exported = (r: ExportResult) => {
    const path = r.path;
    if (path && base.host.reveal) base.toast(`Exported “${r.name}”`, { label: revealLabel, run: () => base.host.reveal!(path) });
    else base.toast(path ? `Exported “${r.name}”` : `Downloaded “${r.name}”`);
  };

  const commands: AppCommands = {
    ...base,
    openExport: () => { setMenu(null); setExporting(true); },
    exportAgain: () => {
      const r = loadRemembered(model.summary.id);
      if (!r.last) {
        setExporting(true);
        return;
      }
      const scope = fitScope(r.last.scope, exportView, selectedObjects);
      if (!scope) {
        base.toast('Open a view to export it again');
        return;
      }
      const job = { format: r.last.format, scope, settings: r.settings[r.last.format], view: exportView, selection: selectedObjects, theme };
      runExport(ws, base.host, job).then(
        (done) => { if (done) exported(done); },
        (e) => base.toast(`Could not export: ${e instanceof Error ? e.message : String(e)}`),
      );
    },
    copyImage: () => {
      if (!exportView) return;
      const what = selectedObjects.length ? 'The selection' : `“${viewName(exportView)}”`;
      const png = pngForClipboard(ws, exportView, selectedObjects, theme);
      // The promise keeps the key press's permission to write while the picture is drawn.
      navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(
        () => base.toast(`${what} copied as an image`),
        (e) => base.toast(`Could not copy the image: ${e instanceof Error ? e.message : String(e)}`),
      );
    },
    openGoTo: () => { setMenu(null); setGoto(true); },
    openFind: () => {
      setMenu(null);
      setFinding((n) => (n ?? 0) + 1);
    },
    toggleSidebar: sidebar.toggle,
    toggleInspector: inspector.toggle,
    toggleProblems: () => setProblemsOpen((o) => !o),
    toggleSpecializations: (open) => setSpecsOpen((o) => open ?? !o),
    importSpecializations: () => { setMenu(null); setImporting(true); },
    setSidebarMode: (m) => {
      setMode(m);
      sidebar.setPane((p) => ({ ...p, open: true }));
      // From the keyboard (⌘⇧V, ⌘⇧M), the tree takes the focus: arrows walk it.
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.sidebar [role="tree"]:not([hidden]), .sidebar .matrix-list')?.focus());
    },
    openView,
    closeTab: (id) => store.set((s) => {
      const i = s.tabs.indexOf(id);
      const tabs = s.tabs.filter((t) => t !== id);
      const active = s.active !== id ? s.active : tabs[Math.min(i, tabs.length - 1)] ?? null;
      return { tabs, active, selection: s.active === active ? s.selection : [] };
    }),
    closeOtherTabs: (id) => store.set((s) => ({ tabs: [id], active: id, selection: s.active === id ? s.selection : [] })),
    cycleTab: (by) => store.set((s) => {
      if (s.tabs.length < 2 || !s.active) return {};
      const i = (s.tabs.indexOf(s.active) + by + s.tabs.length) % s.tabs.length;
      return { active: s.tabs[i], selection: [] };
    }),
    togglePaper: () => store.set((s) => {
      if (!s.active) return {};
      const paper = new Set(s.paper);
      if (paper.has(s.active)) paper.delete(s.active);
      else paper.add(s.active);
      return { paper };
    }),
    fit: () => canvas.current?.fit(),
    zoomTo: (z) => canvas.current?.zoomTo(z),
    zoomBy: (d) => canvas.current?.zoomBy(d),
    selectAll: () => {
      if (!view) return;
      store.set({ selection: [...view.nodes.map((n) => n.id), ...view.connections.filter((c) => !c.hidden).map((c) => c.id)] });
    },
    clearSelection: () => store.set({ selection: [], subject: null }),
    revealInView: (conceptId, viewId) => {
      const views = conceptViews(conceptId);
      const target = viewId ?? (active && views.some((v) => v.id === active) ? active : views[0]?.id);
      if (!target) return;
      openView(target);
      const v = model.view(target)!;
      const ids = occurrences(v, conceptId);
      const c = model.concept(conceptId);
      store.set({ selection: ids, subject: c ? { id: c.id, kind: c.kind, name: c.name } : null, canvasReveal: { ids, seq: ++seq.current } });
    },
    revealInTree: (id) => {
      sidebar.setPane((p) => ({ ...p, open: true }));
      store.set({ treeReveal: { id, seq: ++seq.current } });
    },
    viewsShowing: conceptViews,
    undo,
    redo: () => { const o = model.redo(); if (o) applyOutcome(o, true); },
    rename: (c) => {
      // From the tree (it has the focus), the tree's item is renamed there.
      const inTree = document.activeElement?.closest('.tree') && c.subject;
      const one = !inTree && c.selection.length === 1 ? c.selection[0] : null;
      if (one && c.view?.nodes.some((n) => n.id === one)) return store.set({ renaming: { id: one, where: 'canvas' } });
      if (one) {
        // Connections are renamed in the inspector.
        inspector.setPane((p) => ({ ...p, open: true }));
        return store.set({ renaming: { id: one, where: 'canvas' } });
      }
      if (!c.subject) return;
      sidebar.setPane((p) => ({ ...p, open: true }));
      store.set({ treeReveal: { id: c.subject.id, seq: ++seq.current }, renaming: { id: c.subject.id, where: 'tree' } });
    },
    nudge: (dx, dy) => {
      const s = store.get();
      const v = s.active ? model.view(s.active) : null;
      if (!v) return;
      const selected = new Set(s.selection);
      const byId = new Map(v.nodes.map((n) => [n.id, n]));
      // An object inside a selected one moves with it.
      const carried = (id: string | null): boolean => !!id && (selected.has(id) || carried(byId.get(id)?.parent ?? null));
      const items = v.nodes
        .filter((n) => selected.has(n.id) && !carried(n.parent))
        .map((n) => ({ id: n.id, x: n.bounds.x + dx, y: n.bounds.y + dy }));
      if (items.length) run({ type: 'setBounds', items, nudge: true });
    },
    deleteBendpoints: (ids) => {
      if (ids.length) run({ type: 'deleteBendpoints', ids });
    },
    removeFromView: (ids) => {
      if (ids.length) run({ type: 'removeFromView', ids });
    },
    copyObjects: (cut) => {
      const s = store.get();
      const v = s.active ? model.view(s.active) : null;
      const snapshot = v && model.copySnapshot(s.selection);
      if (!v || !snapshot) return null;
      clipboard.set(snapshot);
      setCanPaste(true);
      // Cut removes what was copied from the view, as Archi's Cut does.
      const objects = s.selection.filter((id) => v.nodes.some((n) => n.id === id) || v.connections.some((c) => c.id === id));
      if (cut && objects.length) run({ type: 'removeFromView', ids: objects, cut: true });
      return snapshot;
    },
    paste: () => {
      const snapshot = clipboard.get();
      const view = store.get().active;
      const offset = view && clipboard.nextOffset(view);
      if (!snapshot || !view || !offset) return;
      const o = run({ type: 'paste', view, snapshot, offset });
      const ids = o?.created?.objects ?? [];
      if (ids.length) store.set({ selection: ids, canvasReveal: { ids, seq: ++seq.current } });
    },
    duplicate: (ids) => {
      const o = run({ type: 'duplicate', ids });
      if (!o?.created) return;
      // A duplicated view opens, as in Archi; a duplicated element is focused in the tree.
      const [view] = o.created.views;
      if (view) return openView(view);
      const [id] = o.created.concepts;
      const c = id ? model.concept(id) : null;
      if (c) store.set({ selection: [], subject: { id, kind: c.kind, name: c.name }, sidebarMode: 'model', treeReveal: { id, seq: ++seq.current } });
    },
    newMatrix: () => {
      const settings = defaultMatrix();
      addMatrix({ ...settings, id: newMatrixId(model), name: freeMatrixName(model, matrixTitle(settings, mm, model)) });
    },
    renameMatrix: (tab) => {
      if (savedMatrices(model).has(tab)) nameMatrix(tab);
    },
    duplicateMatrix: (tab) => {
      const m = savedMatrices(model).get(tab)?.matrix;
      if (m) addMatrix({ ...m, id: newMatrixId(model), name: freeMatrixName(model, `${m.name} copy`) });
    },
    deleteMatrix: (tab) => {
      const e = savedMatrices(model).get(tab);
      if (e) run({ type: 'removeProperty', id: model.summary.id, index: e.index });
    },
    newView: (folder) => {
      const o = run({ type: 'createView', folder: folder && inViews(folder) ? folder : undefined });
      const [id] = o?.created?.views ?? [];
      const v = id ? model.view(id) : null;
      if (!v) return;
      // It opens and is named in the tree, as Archi's NewDiagramCommand does.
      openView(id);
      sidebar.setPane((p) => ({ ...p, open: true }));
      store.set({ subject: { id, kind: 'view', name: v.name }, selection: [], treeReveal: { id, seq: ++seq.current }, renaming: { id, where: 'tree' } });
    },
    align: (ids, alignment) => {
      if (ids.length) run({ type: 'align', ids, alignment });
    },
    layoutView: (scope) => {
      const id = store.get().active;
      const v = id ? model.view(id) : null;
      // The action checks the view; one layout runs at a time.
      if (!v || layout.current) return;
      const running = new AbortController();
      layout.current = running;
      store.set({ layingOut: v.id });
      layoutView(v, mm, store.get().layout, scope, running.signal)
        .then((command) => {
          // `view()` returns the same object until the view changes.
          if (model.view(v.id) !== v) return base.toast('The view changed while it was being laid out, so nothing moved');
          if (!run(command)) return;
          // Bring what was laid out into view.
          const laid = model.view(v.id);
          if (laid) store.set({ canvasReveal: { ids: topOf(laid, scope), seq: ++seq.current } });
        }, (e) => {
          if (!running.signal.aborted) base.toast(`The view could not be laid out: ${e instanceof Error ? e.message : String(e)}`);
        })
        .finally(() => {
          layout.current = null;
          store.set({ layingOut: null });
        });
    },
    cancelLayout: () => layout.current?.abort(),
    addElement: (type, profile, pack) => canvas.current ? canvas.current.addElement(type, profile, pack) : base.toast('Open a view to add elements to it'),
    addNote: () => canvas.current ? canvas.current.addNote() : base.toast('Open a view to add a note to it'),
    addGroup: () => canvas.current ? canvas.current.addGroup() : base.toast('Open a view to add a group to it'),
    connect: () => canvas.current?.connect(),
    deleteFromModel: (ids) => {
      if (!ids.length) return;
      try {
        setDeleting({ ids, impact: model.deleteImpact(ids) });
      } catch (e) {
        base.toast(e instanceof Error ? e.message : String(e));
      }
    },
  };

  const context = (over?: Partial<ActionContext>): ActionContext => {
    const s = store.get();
    const v = s.active ? model.view(s.active) : null;
    return {
      hasModel: true,
      view: v,
      selection: s.selection,
      node: s.selection.length === 1 ? v?.nodes.find((n) => n.id === s.selection[0]) ?? null : null,
      subject: s.subject,
      group: s.active && isMatrixTab(s.active) ? s.group : null,
      tabs: s.tabs,
      tab: null,
      theme,
      paper: !!v && s.paper.has(v.id),
      panes: { sidebar: sidebar.pane.open, inspector: inspector.pane.open, problems: problemsOpen, specializations: specsOpen },
      profiles: model.profiles(),
      sidebarMode: s.sidebarMode,
      history,
      canPaste,
      layingOut: !!v && s.layingOut === v.id,
      app: commands,
      ...over,
    };
  };
  handle.current = {
    context: () => context(),
    snapshot: () => {
      const s = store.get();
      return { tabs: s.tabs, active: s.active, sidebarMode: s.sidebarMode, expanded: s.expanded, paper: s.paper };
    },
  };

  // The desktop app's Edit menu sends native copy, cut and paste events (⌘C, ⌘X and ⌘V are
  // handled as keys first, and those never reach here). Outside a text field they copy and
  // paste diagram objects, and carry the snapshot on the system clipboard so another window
  // can paste it. WebKit enables the menu items only when `before*` is cancelled.
  useEffect(() => {
    const mine = () => !isTyping(document.activeElement) && !overlayOpen();
    const enable = (e: Event) => { if (mine()) e.preventDefault(); };
    const copy = (cut: boolean) => (e: ClipboardEvent) => {
      if (!mine()) return;
      const c = handle.current?.context();
      const a = action(cut ? 'edit.cut' : 'edit.copy');
      if (!c || !isEnabled(a, c)) return;
      const snapshot = c.app.copyObjects(cut);
      if (!snapshot) return;
      e.preventDefault();
      e.clipboardData?.setData(SNAPSHOT_MIME, JSON.stringify(snapshot));
      const names = c.view?.nodes.filter((n) => c.selection.includes(n.id)).map((n) => n.name).filter(Boolean) ?? [];
      e.clipboardData?.setData('text/plain', names.join('\n'));
    };
    const paste = (e: ClipboardEvent) => {
      if (!mine()) return;
      const data = e.clipboardData?.getData(SNAPSHOT_MIME);
      if (data) {
        try {
          clipboard.adopt(JSON.parse(data));
          setCanPaste(true);
        } catch {
          // Not a snapshot of ours: paste what is held.
        }
      }
      const c = handle.current?.context();
      if (!c || !clipboard.get()) return;
      e.preventDefault();
      const a = action('edit.paste');
      if (isEnabled(a, { ...c, canPaste: true })) c.app.paste();
    };
    const onCopy = copy(false);
    const onCut = copy(true);
    const events: [string, EventListener][] = [
      ['beforecopy', enable], ['beforecut', enable], ['beforepaste', enable],
      ['copy', onCopy as EventListener], ['cut', onCut as EventListener], ['paste', paste as EventListener],
    ];
    for (const [name, fn] of events) document.addEventListener(name, fn);
    return () => { for (const [name, fn] of events) document.removeEventListener(name, fn); };
  }, [handle]);

  // Canvas selection → the inspector's subject and the tree.
  useEffect(() => {
    if (!view || selection.length !== 1) return;
    const node = view.nodes.find((n) => n.id === selection[0]);
    const conn = view.connections.find((c) => c.id === selection[0]);
    const id = node?.concept ?? conn?.relationship;
    const s = store.get();
    if (!id || s.subject?.id === id) return;
    const c = model.concept(id);
    if (!c) return;
    store.set({ subject: { id, kind: c.kind, name: c.name } });
    if (s.sidebarMode === 'model') store.set({ treeReveal: { id, seq: ++seq.current } });
  }, [selection, view, model, store]);

  /** Focus a concept, view or folder from the tree, the inspector or ⌘P. */
  const focus = useCallback((subject: Subject, revealTree: boolean) => {
    if (subject.kind === 'view') return openView(subject.id);
    const s = store.get();
    const v = s.active ? model.view(s.active) : null;
    const ids = v ? occurrences(v, subject.id) : [];
    store.set({ subject, selection: ids, ...(revealTree ? { treeReveal: { id: subject.id, seq: ++seq.current } } : {}), ...(ids.length && revealTree ? { canvasReveal: { ids, seq: ++seq.current } } : {}) });
  }, [model, store, openView, occurrences]);

  const showMenu = (spec: MenuSpec[], x: number, y: number, over: Partial<ActionContext>, title?: string) => {
    const items = buildMenu(spec, context(over));
    if (items.length) setMenu({ x, y, items, title });
  };

  const onCanvasMenu = (t: CanvasTarget) => {
    if (t.kind === 'pane') return showMenu(MENUS.pane, t.x, t.y, {});
    const s = store.get();
    const v = s.active ? model.view(s.active) : null;
    const node = v?.nodes.find((n) => n.id === t.id);
    const conn = v?.connections.find((c) => c.id === t.id);
    const conceptId = node?.concept ?? conn?.relationship;
    const c = conceptId ? model.concept(conceptId) : null;
    const subject: Subject | null = c ? { id: c.id, kind: c.kind, name: c.name } : null;
    showMenu(t.kind === 'node' ? MENUS.node : MENUS.edge, t.x, t.y, { subject, node: node ?? null }, c?.name || node?.name || undefined);
  };

  const onTreeMenu = (item: TreeItem, x: number, y: number) => {
    // The Views folder itself has no row to rename: its menu is New view alone.
    if (item.type === 'diagrams') return showMenu(['create.view'], x, y, { subject: subjectOf(item) });
    if (item.kind === 'folder' && inViews(item.id)) return showMenu(MENUS.viewsFolder, x, y, { subject: subjectOf(item) }, item.name || undefined);
    if (item.kind === 'view') return showMenu(MENUS.tab.slice(0, 0).concat(['item.copyName', 'item.copyId']), x, y, { subject: subjectOf(item) }, item.name);
    showMenu(MENUS.tree, x, y, { subject: subjectOf(item) }, item.name || undefined);
  };

  const pick = (hit: Pick<SearchHit, 'id' | 'kind' | 'name'>, inView: boolean) => {
    const subject: Subject = { id: hit.id, kind: hit.kind, name: hit.name };
    if (hit.kind === 'view') openView(hit.id);
    else if (inView && conceptViews(hit.id).length) commands.revealInView(hit.id);
    else focus(subject, true);
  };

  // Opened from the library at a view or element (the workspace is mounted once per model);
  // else a model with one view (a new blank one) opens it: there is nothing to pick.
  useEffect(() => {
    if (!at) {
      if (restore) return;
      const views = treeViews(model);
      if (views.length === 1) openView(views[0].id);
      return;
    }
    const v = model.view(at);
    const c = v ? null : model.concept(at);
    if (v) pick({ id: at, kind: 'view', name: v.name }, false);
    else if (c) pick(c, true);
  }, []);

  /** Shows a find hit: selected on the canvas, or in the model tree. */
  const showFound = (hit: FindHit, scope: FindScope) => {
    if (scope === 'view') return selectOnCanvas([hit.id]);
    if (!hit.kind) return;
    store.set({ sidebarMode: 'model', subject: { id: hit.subject, kind: hit.kind, name: hit.text } });
    commands.revealInTree(hit.subject);
  };

  /** Selects objects and connections of the open view and scrolls them into sight. */
  const selectOnCanvas = (ids: string[]) => store.set({ selection: ids, canvasReveal: { ids, seq: ++seq.current } });

  /** Jumps to a problem: the object or connection in its view, a concept where a view shows it
   *  (else in the tree), a view by opening it. */
  const revealProblem = (p: Problem) => {
    if (!p.id) return;
    if (p.view) {
      openView(p.view);
      store.set({ selection: [p.id], canvasReveal: { ids: [p.id], seq: ++seq.current } });
    } else if (model.view(p.id)) {
      openView(p.id);
    } else if (model.concept(p.id) && conceptViews(p.id).length) {
      commands.revealInView(p.id);
    } else {
      const c = model.concept(p.id);
      if (c) store.set({ subject: { id: c.id, kind: c.kind, name: c.name } });
      commands.revealInTree(p.id);
    }
  };

  /** Imports the chosen specializations from a pack's or model file's bytes, in one step. */
  const importProfiles = (source: Uint8Array, picks: ProfilePick[]) => {
    try {
      const r = model.importProfiles(source, picks);
      if (r.outcome) applyOutcome(r.outcome, false);
      base.toast(`Added ${r.added.length}, skipped ${r.skipped.length} already present`);
    } catch (e) {
      base.toast(e instanceof Error ? e.message : String(e));
    }
  };

  /** Asks for an image file, adds it to the model and gives it to a specialization. */
  const chooseProfileImage = async (profile: string) => {
    const file = await pickImageFile();
    if (!file) return;
    try {
      const path = model.addImage(new Uint8Array(await file.arrayBuffer()), file.name);
      run({ type: 'setProfileImage', id: profile, image: path });
    } catch (e) {
      base.toast(e instanceof Error ? e.message : String(e));
    }
  };

  /** Selects the concepts that have a specialization: their objects in the open view, else in
   *  the first view showing any, else the first of them in the tree. */
  const selectUses = (profile: string) => {
    const uses = model.profileUses(profile) ?? [];
    if (!uses.length) return;
    const shownIn = (v: ViewData) => uses.flatMap((u) => occurrences(v, u.id));
    const current = active ? model.view(active) : null;
    const candidates = [current, ...uses.flatMap((u) => conceptViews(u.id)).map((v) => model.view(v.id))];
    const v = candidates.find((c): c is ViewData => !!c && shownIn(c).length > 0);
    if (v) {
      openView(v.id);
      selectOnCanvas(shownIn(v));
      return;
    }
    const [u] = uses;
    store.set({ sidebarMode: 'model', subject: { id: u.id, kind: u.kind, name: u.name } });
    commands.revealInTree(u.id);
  };

  /** A problem's repair; choosing an image asks for a file first. */
  const fixProblem = (p: Problem) => {
    const repair = p.fix?.repair;
    if (!repair) return;
    if (repair.kind === 'chooseImage') void chooseProfileImage(repair.profile);
    else run({ type: 'repair', repair });
  };

  /** ⌘P found nothing: create an element with that name, in the open view if there is one. */
  const createNamed = (name: string) => {
    if (canvas.current && view?.kind === 'archimate') canvas.current.createNamed(name);
    else setModelPicker(name);
  };

  const ctx = context();
  const sidebarStyle = { width: sidebar.pane.width };
  return (
    <WorkspaceContext value={ws}>
      <div className="app workspace">
        <Toolbar.Root render={<header />} className="toolbar ws-toolbar" aria-label="Workspace">
          <ToolButton className="icon-btn back" onClick={base.closeModel} aria-label="Close model and go back to the library" data-tip="Back to the library">
            <BackIcon />
          </ToolButton>
          <div className="doc-title">
            {/* The model itself, in the inspector: its name is edited there. */}
            <ToolButton className="doc-name" data-tip={`${file.path ?? file.name}: show the model in the inspector`} onClick={() => {
              focus({ id: summary.id, kind: 'other', name: summary.name }, false);
              inspector.setPane((p) => ({ ...p, open: true }));
            }}>{summary.name || file.name}</ToolButton>
            {history.dirty && <span className="dirty-dot" role="img" aria-label="Unsaved changes" data-tip={`Unsaved changes (${hintOf('file.save')} to save)`} />}
            {tabName && (
              <>
                <span className="crumb-sep">/</span>
                <span className="crumb" data-tip={tabName}>{tabName}</span>
              </>
            )}
          </div>
          <span className="spacer" />
          <ToolButton className="btn small save-btn" disabled={!unsaved} onClick={base.save} data-tip={`Save (${hintOf('file.save')})`}>
            {unsaved ? 'Save' : 'Saved'}
          </ToolButton>
          <Toolbar.Group className="history-btns" aria-label="History">
            <ToolButton className="icon-btn" disabled={!history.undo} onClick={commands.undo} aria-label={history.undo ? `Undo ${history.undo}` : 'Undo'} data-tip={history.undo ? `Undo ${history.undo} (${hintOf('edit.undo')})` : 'Nothing to undo'}>
              <UndoIcon />
            </ToolButton>
            <ToolButton className="icon-btn" disabled={!history.redo} onClick={commands.redo} aria-label={history.redo ? `Redo ${history.redo}` : 'Redo'} data-tip={history.redo ? `Redo ${history.redo} (${hintOf('edit.redo')})` : 'Nothing to redo'}>
              <RedoIcon />
            </ToolButton>
          </Toolbar.Group>
          <Toolbar.Separator className="toolbar-sep" />
          <ToolButton className="search-btn" onClick={commands.openGoTo} data-tip={`Go to an element, relationship or view (${hintOf('goto.open')})`}>
            <SearchIcon />
            <span className="search-label">Go to…</span>
            <kbd>{hintOf('goto.open')}</kbd>
          </ToolButton>
          <ToolButton className="kbd-btn" onClick={base.openPalette} data-tip={`Command palette (${hintOf('palette.open')})`} aria-label="Command palette">
            <kbd>{hintOf('palette.open')}</kbd>
          </ToolButton>
          <Toolbar.Separator className="toolbar-sep" />
          <ToolButton
            className={`problems-btn${report.errors ? ' has errors' : report.warnings ? ' has' : ''}${problemsOpen ? ' on' : ''}`}
            onClick={() => setProblemsOpen((o) => !o)}
            aria-pressed={problemsOpen}
            data-tip={problemCount ? 'Show problems' : `No problems: ${report.relationships} relationships checked against ArchiMate 3.2`}
          >
            {report.errors ? <ErrorIcon /> : report.warnings ? <WarningIcon /> : <CheckCircleIcon />}
            <span>{problemCount ? `${problemCount} problem${problemCount === 1 ? '' : 's'}` : 'No problems'}</span>
          </ToolButton>
          <Toolbar.Separator className="toolbar-sep" />
          <ToolButton className={`icon-btn${sidebar.pane.open ? ' on' : ''}`} aria-pressed={sidebar.pane.open} aria-label="Sidebar" data-tip={`Sidebar (${hintOf('layout.sidebar')})`} onClick={sidebar.toggle}><SidebarIcon /></ToolButton>
          <ToolButton className={`icon-btn${inspector.pane.open ? ' on' : ''}`} aria-pressed={inspector.pane.open} aria-label="Inspector" data-tip={`Inspector (${hintOf('layout.inspector')})`} onClick={inspector.toggle}><InspectorIcon /></ToolButton>
          <ThemeToggle inToolbar />
        </Toolbar.Root>
        <div className="ws-body">
          {sidebar.pane.open && (
            <aside className="sidebar" style={sidebarStyle} aria-label="Model">
              <div className="pane-head">
                <SidebarTabs.Root value={mode} onValueChange={(m) => setMode(m as typeof mode)}>
                  <SidebarTabs.List className="segmented" aria-label="Sidebar">
                    {SIDEBAR_MODES.map(({ mode: m, label, tip }) => (
                      <SidebarTabs.Tab key={m} value={m} className={(t) => (t.active ? 'on' : '')} data-tip={`${tip} (${hintOf(`layout.${m}`)})`}>
                        {label}
                      </SidebarTabs.Tab>
                    ))}
                  </SidebarTabs.List>
                </SidebarTabs.Root>
                <span className="pane-meta">{mode === 'views' ? `${summary.stats.views + summary.stats.sketchViews + summary.stats.canvasViews}` : mode === 'matrices' ? `${matrices.size}` : `${summary.stats.elements + summary.stats.relationships}`}</span>
              </div>
              {mode === 'matrices' && (
                <MatrixList
                  matrices={matrices}
                  onOpen={openView}
                  onStartRename={commands.renameMatrix}
                  onRename={(tab, name) => updateMatrix(tab, { name })}
                  onDelete={commands.deleteMatrix}
                  onNew={commands.newMatrix}
                  onMenu={(tab, x, y) => showMenu(MENUS.matrix, x, y, { tab }, matrices.get(tab)?.matrix.name || undefined)}
                />
              )}
              {/* Mounted under the Matrices list too: a reveal (↵ on a matrix header) turns the
                  sidebar to it. */}
              <ModelTree
                hidden={mode === 'matrices'}
                onOpenView={(id) => {
                  // The clicked view becomes the subject, with nothing selected on its canvas:
                  // F2 then renames the view, not what was selected in it.
                  openView(id);
                  const v = model.view(id);
                  if (v) store.set({ subject: { id, kind: 'view', name: v.name }, selection: [] });
                }}
                onSelect={(item) => focus(subjectOf(item), false)}
                onMenu={onTreeMenu}
              />
            </aside>
          )}
          {sidebar.pane.open && (
            <Splitter side="left" size={sidebar.pane.width} setSize={sidebar.resize} hide={sidebar.toggle} min={220} max={480} label="sidebar" />
          )}
          <main className="ws-main">
            <Tabs
              matrices={matrices}
              onActivate={(id) => store.set((s) => ({ active: id, selection: s.active === id ? s.selection : [] }))}
              onClose={commands.closeTab}
              onMenu={(id, x, y) => showMenu(isMatrixTab(id) ? MENUS.matrixTab : MENUS.tab, x, y, { tab: id, paper: store.get().paper.has(id) })}
            />
            <div className="ws-canvas" ref={canvasArea}>
              {finding && (
                <FindReplace
                  key={finding}
                  view={view?.kind === 'archimate' ? view.id : null}
                  onShow={showFound}
                  onShowAll={(hits) => selectOnCanvas(hits.map((h) => h.id))}
                  onClose={() => setFinding(null)}
                />
              )}
              {matrix ? (
                <MatrixPane key={active} settings={matrix} onFocus={focus} onChange={(m) => updateMatrix(active!, m)} />
              ) : view?.kind === 'archimate' ? (
                <Canvas view={view} api={canvas} context={ctx} onMenu={onCanvasMenu} onOpenView={openView} />
              ) : view ? (
                <Unsupported view={view} />
              ) : (
                <PickAView model={model} mm={mm} onOpen={openView} />
              )}
              {modelPicker !== null && (
                <ElementPicker
                  request={{ at: { x: 40, y: 40 }, name: modelPicker }}
                  within={canvasArea.current}
                  onClose={() => setModelPicker(null)}
                  onPick={(p) => {
                    const name = modelPicker;
                    setModelPicker(null);
                    const o = run({ type: 'createElement', elementType: p.type, name });
                    const id = o?.created?.concepts[0];
                    if (id) {
                      store.set({ subject: { id, kind: 'element', name }, sidebarMode: 'model' });
                      commands.revealInTree(id);
                    }
                  }}
                />
              )}
            </div>
            {problemsOpen && (
              <BottomPanel storageKey="strata.problems.height" height={220} label="problems" onClose={() => setProblemsOpen(false)}>
                <ProblemsPanel report={report} onReveal={revealProblem} onFix={fixProblem} onClose={() => setProblemsOpen(false)} />
              </BottomPanel>
            )}
            {specsOpen && (
              <BottomPanel storageKey="strata.specializations.height" height={300} label="specializations" onClose={() => setSpecsOpen(false)}>
                <SpecializationsPanel onChooseImage={(id) => void chooseProfileImage(id)} onSelectUses={selectUses} onClose={() => setSpecsOpen(false)} />
              </BottomPanel>
            )}
          </main>
          {inspector.pane.open && (
            <>
              <Splitter side="right" size={inspector.pane.width} setSize={inspector.resize} hide={inspector.toggle} min={260} max={520} label="inspector" />
              <div className="inspector-wrap" style={{ width: inspector.pane.width }}>
                <Inspector app={commands} onFocus={focus} />
              </div>
            </>
          )}
        </div>
        {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
        {deleting && (
          <DeleteDialog
            impact={deleting.impact}
            onClose={(ok) => {
              const { ids, impact } = deleting;
              setDeleting(null);
              if (!ok) return;
              const o = run({ type: 'deleteFromModel', ids });
              if (o) {
                const what = impact.items.length === 1 ? `“${impact.items[0].name || 'Unnamed'}”` : `${impact.items.length} items`;
                base.toast(`Deleted ${what}. ${hintOf('edit.undo')} to undo.`);
              }
            }}
          />
        )}
        {importing && <ImportSpecializationsDialog onImport={importProfiles} onClose={() => setImporting(false)} />}
        {exporting && (
          <ExportDialog
            view={exportView}
            selection={selectedObjects}
            theme={theme}
            host={base.host}
            onDone={(r) => { setExporting(false); exported(r); }}
            onClose={() => setExporting(false)}
          />
        )}
        {goto && <GoTo onPick={pick} onCreate={createNamed} onClose={() => setGoto(false)} />}
      </div>
    </WorkspaceContext>
  );
}

/** "Delete … from the model?", listing what else goes and the views that lose objects. */
function DeleteDialog({ impact, onClose }: { impact: DeleteImpact; onClose(ok: boolean): void }) {
  const one = impact.items.length === 1 ? impact.items[0] : null;
  const title = one ? `Delete “${one.name || 'Unnamed'}” from the model?` : `Delete ${impact.items.length} items from the model?`;
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  return (
    <Dialog<boolean>
      title={title}
      cancel={false}
      onClose={onClose}
      buttons={[
        { label: 'Cancel', value: false },
        { label: 'Delete', value: true, kind: 'danger', autoFocus: true },
      ]}
    >
      <p>
        {one ? 'It is' : 'They are'} removed from the model and from every view.
        {impact.relationships > 0 && ` ${count(impact.relationships, 'relationship')} attached to ${one ? 'it' : 'them'} ${impact.relationships === 1 ? 'goes' : 'go'} too.`}
      </p>
      {impact.views.length > 0 ? (
        <>
          <p className="confirm-sub">Removed from {count(impact.views.length, 'view')}:</p>
          <ul className="confirm-list">
            {impact.views.map((v) => (
              <li key={v.id}>
                <DiagramIcon />
                <span className="confirm-name">{v.name || 'Unnamed view'}</span>
                <span className="confirm-meta">
                  {[v.objects && count(v.objects, 'object'), v.connections && count(v.connections, 'connection')].filter(Boolean).join(', ')}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="confirm-sub">{one ? 'It is' : 'They are'} not shown in any view.</p>
      )}
    </Dialog>
  );
}

/** The latest problems report; re-renders when it is recomputed after edits. */
function useProblems(model: OpenModel) {
  return useSyncExternalStore(model.subscribeProblems, model.latestProblems);
}

function Unsupported({ view }: { view: ViewData }) {
  const kind = view.kind === 'sketch' ? 'Sketch' : 'Canvas';
  return (
    <div className="ws-empty" role="status">
      <PaperIcon size={28} />
      <h2>{kind} views are not supported yet</h2>
      <p>
        “{view.name || 'Unnamed view'}” holds {view.unsupportedObjects} object{view.unsupportedObjects === 1 ? '' : 's'}.
        It is kept unchanged when you save.
      </p>
    </div>
  );
}

/** The model's views, in the model tree's order. */
function treeViews(model: OpenModel): TreeItem[] {
  const out: TreeItem[] = [];
  const walk = (items: TreeItem[]) => items.forEach((i) => (i.kind === 'folder' ? walk(model.folderChildren(i.id) ?? []) : i.kind === 'view' && out.push(i)));
  const d = (model.folderChildren(null) ?? []).find((f) => f.type === 'diagrams');
  if (d) walk(model.folderChildren(d.id) ?? []);
  return out;
}

function PickAView({ model, mm, onOpen }: { model: OpenModel; mm: Metamodel; onOpen(id: string): void }) {
  const rev = useModelRev(model);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const views = useMemo(() => treeViews(model), [model, rev]);
  return (
    <div className="ws-empty pick">
      <DiagramIcon />
      <h2>Pick a view</h2>
      <p>
        {views.length ? `This model has ${views.length} view${views.length === 1 ? '' : 's'}. Open one from the sidebar, or press ` : 'This model has no views. Browse its concepts in the sidebar, or press '}
        <kbd>{hintOf('goto.open')}</kbd> to go to anything by name.
      </p>
      {views.length > 0 && (
        <ul className="pick-list">
          {views.slice(0, 8).map((v) => {
            const data = model.view(v.id);
            return (
              <li key={v.id}>
                <button onClick={() => onOpen(v.id)}>
                  <DiagramIcon />
                  <span className="pick-name">{v.name || 'Unnamed view'}</span>
                  {data?.viewpoint && <span className="pick-meta">{viewpointName(mm, data.viewpoint)}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {views.length > 8 && <p className="pick-more">and {views.length - 8} more in the sidebar</p>}
    </div>
  );
}

/** The sidebar's lists, in the order of its tabs. */
const SIDEBAR_MODES: { mode: SidebarMode; label: string; tip: string }[] = [
  { mode: 'views', label: 'Views', tip: 'Views' },
  { mode: 'model', label: 'Model', tip: 'Model tree' },
  { mode: 'matrices', label: 'Matrices', tip: 'Relationship matrices' },
];

/** A file's name for the window title: without its model extension (`Archisurance.archimate`
 *  is `Archisurance`). */
export function fileTitle(name: string): string {
  return name.replace(/\.(archimate|xml)$/i, '') || name;
}
